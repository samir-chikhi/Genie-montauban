# 1. Marché & clients

Avant les requêtes, savoir qui achète et avec quels mots. On part des **échanges
clients réels**, jamais d'une persona inventée.
Entrées : 5 échanges clients minimum (e-mails, avis, notes d'appel, formulaires), pages du site.
Sortie : `seo/contexte.md` (lu par tous les autres départements).

## Agent — Analyste marché
Résume l'offre, les clients et leurs mots en une fiche de contexte.
Règles : citer les clients mot pour mot ; chaque affirmation renvoie à un échange
(« éch. 3 ») ; ce qui n'est pas sourcé est marqué `[hypothèse]`.

## Skills
1. **Fiche client** — 5 échanges → tableau *besoin / frein / mots exacts / échange source*.
2. **Offres et pages** — tableau *offre → URL qui la vend* (lire le code). Offre sans page = trou à signaler ; page sans offre = à questionner.
3. **Zone servie** — liste des villes/secteurs où l'activité travaille *vraiment* (preuves : adresses clients, avis, déplacements), distinguée de la zone souhaitée.
4. **Mots du client** — lexique des expressions clients telles quelles ; en regard, le jargon du site à éviter ou à doubler.

## Prompts (livrables)
- **Les 10 questions avant achat** — les questions qu'un client pose avant de choisir, chacune avec sa source.
- **Les objections** — raisons de ne pas acheter, classées par fréquence dans les échanges.
- **Les déclencheurs** — le moment / l'événement où le client commence à chercher.
- **La fiche de contexte** — une page : offre, clients, zone, mots, questions, objections, déclencheurs, pages. C'est le fichier `seo/contexte.md`.

## Workflow — Contexte en 30 minutes
Échanges clients → fiche client → offres et pages → zone → fiche de contexte → **validation humaine** (la fiche n'est utilisée qu'une fois validée).
