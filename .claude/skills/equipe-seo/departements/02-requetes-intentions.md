# 2. Requêtes & intentions

Les requêtes viennent des données Search Console et des mots des clients. Chacune
est classée par le **type de page que Google montre en tête**.
Entrées : `seo/contexte.md`, export Search Console (requêtes, 3 mois), top 3 copié si disponible.
Sortie : `seo/requetes.md`.

## Agent — Chercheur de requêtes
Liste les requêtes business de l'activité et de la zone.
Règles : aucun volume inventé (colonne « volume » vide si non fourni) ; une requête
sans client derrière n'est pas prioritaire.

## Skills
1. **Tri business** — classer chaque requête selon le type de page du top 3 (article, page service, produit, comparatif/classement, local). Sans top 3 fourni : `[top 3 à copier]`.
2. **Familles de requêtes** — regrouper les variantes (synonymes, pluriels, ordre des mots) qui méritent **la même page** ; une famille = une URL cible.
3. **Requêtes locales** — décliner service × ville sans pages dupliquées : une page par zone réellement servie, avec contenu propre (sinon, une seule page avec section zones).
4. **Requêtes à écarter** — retirer les marques des autres, les recherches d'emploi, de définition pure, de gratuit sans lien avec l'offre.

## Prompts (livrables)
- **Requêtes depuis Search Console** — les requêtes qui montrent déjà le site, triées par impressions, avec position moyenne et page qui ressort.
- **Requêtes depuis vos offres** — pour chaque offre, les mots qu'un client taperait (partir du lexique client du dép. 1).
- **Intention d'une requête** — ce que la personne veut faire, en une phrase (s'informer, comparer, acheter, se rendre sur place).
- **Priorité** — note unique sur 10 = potentiel business × volume (si fourni) × accessibilité (dép. 3). Expliquer la note en une ligne.

## Workflow — Liste de requêtes
Collecte (GSC + offres) → tri business → familles → écartées → priorité → **validation** → `seo/requetes.md` (colonnes : famille, requête principale, variantes, intention, type de page, URL cible existante ou « à créer », priorité).
