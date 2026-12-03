# Génie Montauban — site

Site vitrine + réservation d'un tiers-lieu associatif (ESS, éducation populaire) à
Montauban. HTML/CSS/JS statique, **pas de build**. Servi par **GitHub Pages**
depuis `main` (repo `samir-chikhi/Genie-montauban`, domaine `genie-montauban.fr`).

Samir n'est pas développeur : privilégier les explications claires et les
procédures pas-à-pas quand une action lui revient.

## Déploiement

- **Front** : tout push sur `main` déclenche `.github/workflows/deploy.yml` →
  lance `python generate_seo.py` (régénère `sitemap.xml`, `llms.txt`, `md/*`),
  committe ces fichiers via github-actions[bot], puis déploie Pages.
  → Ne PAS lancer `generate_seo.py` en local (Python bloqué par une stratégie
  de contrôle d'application sur cette machine) ; laisser le workflow le faire.
- **Cron** : le même workflow tourne aussi chaque jour à 5h17 UTC. Le bot
  committe sur `main` → **toujours `git fetch` + rebase avant un push**.
- Pages est en mode **GitHub Actions** (depuis le 29/09/2026, avant : « deploy from branch » qui publiait TOUT le dépôt). Le workflow ne publie que la liste blanche de l'étape « Préparer le dossier publié » : **nouvelle page ou nouveau dossier public → l'y ajouter**, sinon 404.
- Menu et pied de page : modifier `_partials/header.html` / `footer.html` (sprite d'icônes inclus), puis `node tools/sync-partials.js` (le workflow le relance aussi). Ne pas éditer les menus page par page.
- Styles : `assets/css/v2.css` (pages refonte), `assets/css/v2-chrome.css` (menu/pied, chargé partout). Signature visuelle : arc surbaissé de la façade, icônes SVG au trait, titres Bricolage Grotesque.
- **Backend** = `apps-script.gs`, un projet Google Apps Script séparé.
  L'éditer dans le repo ne change **rien** en prod tant que Samir (ou moi via
  navigateur, compte `genie.montauban@gmail.com`) n'a pas collé le fichier dans
  l'éditeur Apps Script et créé une **nouvelle version** du déploiement
  (Déployer → Gérer les déploiements → ✏️ → Nouvelle version). URL `/exec`
  stable, ne pas en créer une nouvelle.
  Éditeur du projet : https://script.google.com/home/projects/1hp94h-HUso8eLuValPLHS993co3UO-GzzskUqu44yuE1ayO05Ta2i2Jo/edit
  (`apps-script-switchbot.gs` y est le fichier **switchbot**).

## Points fragiles

- **Cache des lectures (v87, déc. 2026)** : `getAll` (admin) et `GET_DISPO`
  sont servis depuis CacheService, sous un numéro de version. Les écritures
  passées par `doGet`/`doPost` invalident le cache automatiquement (bloc
  `finally`). **Tout nouveau déclencheur ou outil d'éditeur qui écrit dans
  `Reservations`, `Adhesions` ou `Config` doit appeler `donneesModifiees()`**,
  sinon l'admin et les plannings restent jusqu'à 5 min en retard. Une action
  API en lecture seule s'ajoute à `ACTIONS_LECTURE`.
- **Un seul projet Apps Script et un seul déploiement actif** (`AKfycbyJ-Dk`).
  Le 03/12/2026, d'anciens backends (« calendrier », « Backend Génie
  Montauban ») avaient encore des URL publiques sans contrôle d'accès sur le
  classeur de prod : archivés et mis à la corbeille. Ne jamais laisser un
  ancien déploiement actif.
- **Projet Cloud du script** : depuis le 03/12/2026 (v93, avis Google), le script est relié au projet
  Google Cloud standard `genie-montauban` (n° 1039300190388), écran OAuth « En production ». Le manifeste
  `appsscript.json` liste ses `oauthScopes` à la main : **tout nouveau service Google utilisé dans le code
  doit y être ajouté**, sinon erreur d'autorisation (et c'est Samir qui clique « Autoriser »).

- **Pages privées** en `noindex,nofollow` : `admin.html`, `mon-compte.html`,
  `crypto-session*.html`, `reunion-conseil-*.html`. Ne PAS les remettre dans
  `robots.txt` (ça publiait leurs URLs). Le lien « Admin » discret dans le
  footer (`.footer-legal`, `opacity:.55`, `rel="nofollow"`) est **voulu** par
  Samir pour accéder à l'admin.
- **Footer** : bloc identique sur les 15 pages publiques. Styles autoportants
  dans `assets/css/footer.css` (13 pages ne chargent pas `assets/css/site.css`).
- **Jamais de lecture directe du Google Sheet depuis le navigateur.** La page
  d'accueil lisait l'onglet `Avis_Qualite` via `/gviz/tq`, ce qui imposait de
  partager le classeur en « lecture pour tous » — donc de rendre publics
  `Clients`, `Reservations`, `Adhesions`, `Tokens` et `Config` (fuite constatée
  le 22/09/2026, cf. `SECURITE-URGENCE-2026-09.md`). Toute donnée affichée passe
  par l'API Apps Script, qui filtre. Aucun secret (mot de passe, empreinte, clé
  API) dans le classeur ni dans le dépôt : Propriétés du script uniquement.
- **HelloAsso** : creds + `HELLOASSO_WEBHOOK_SECRET` dans les Propriétés du
  script ; l'URL de callback doit finir par `?whsecret=<ce secret>`.
- `generate_seo.py` : la liste `PAGES` pilote le sitemap ET les miroirs md.
  Une page indexable absente de cette liste n'est ni dans le sitemap ni dans
  `md/`.

## Équipe SEO : règles communes

**Toute question SEO / référencement → lancer d'office le skill `equipe-seo`**, sans
attendre qu'il soit nommé. Hook `SessionStart` (`.claude/settings.json` →
`tools/install-equipe-seo.js`) : installe le skill dans `~/.claude/skills` + la consigne
dans `~/.claude/CLAUDE.md` sur toute machine, et signale `seo/A-FAIRE.md`. Skill `equipe-seo` (`.claude/skills/equipe-seo/`, 10 départements). Livrables dans
`seo/` (hors liste blanche Pages → jamais publié). Ordre : dép. 1-2-3, puis 4-5-6
page par page, puis 7-8-9, et le 10 chaque mois.

Mon site : https://genie-montauban.fr
Ce que je vends, à qui : un tiers-lieu associatif (coworking, bureaux privés, salles
de réunion 4-40 pers., accompagnement de projets, ateliers) pour indépendants,
associations, porteurs de projet et habitants du quartier.
Ma zone : Montauban (200 m de la gare) et Tarn-et-Garonne.

Règles de toute l'équipe :
- Une requête, une page. Avant de proposer une page, vérifier qu'elle n'existe pas déjà.
- Le top 3 Google décide du type de page (article, page service, page produit, comparatif).
- Une requête sans client derrière n'est pas une priorité, même avec du volume.
- Chaque page cible reçoit au moins 3 à 5 liens internes, dans le texte, avec l'ancre exacte.
- Une page modifiée se juge à 90 jours, jamais avant.
- Aucun chiffre, aucune position, aucun volume qui ne vienne des données que je fournis.
- Rien n'est publié sans ma validation — **sauf** les améliorations SEO courantes, que Samir a autorisées le 03/12/2026 à publier directement sur `main` dans les garde-fous de `seo/tache-seo-autonome.md` (pas de fait inventé, pas de page privée, pas de paiement/formulaire, règle des 90 jours).
- Spécifique au site : nouvelle page → liste blanche du workflow + liste `PAGES` de
  `generate_seo.py` ; menus via `_partials/` ; pages privées restent en `noindex`.

## Mémoire détaillée

Voir `~/.claude/projects/.../memory/` (chargée à chaque session via `MEMORY.md`) :
redéploiement Apps Script, rebase cron, intégration HelloAsso, audit sécurité,
récupération de branche périmée, et la consigne « travailler économe en tokens »
(concision, pas de relecture inutile, batching, sous-agents seulement si demandé).
