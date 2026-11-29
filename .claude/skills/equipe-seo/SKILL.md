---
name: equipe-seo
description: "Équipe SEO en 10 départements (marché, requêtes, concurrents/top 3, pages, titres, maillage, backlinks, fiche Google/avis, GEO/citations IA, suivi). Chaque département a 1 agent, 4 skills, 4 prompts, 1 workflow. À utiliser pour tout travail SEO sur un projet de site : « équipe SEO », « département N », « fiche de contexte », « liste de requêtes », « brief de page », « titres du mois », « plan de maillage », « backlinks », « fiche Google », « avis », « GEO », « point du mois », « quick wins », « verdict à 90 jours ». Prépare, ne publie jamais sans validation."
---

# Équipe SEO — 10 départements

Source : guide « L'équipe SEO dans Claude Opus 5.5 : 10 départements, 100 ressources »
(Notion public, nov. 2026), adapté à Claude Code. Le guide ne donne que le nom et
le rôle de chaque ressource ; les procédures détaillées ci-dessous en sont une
mise en œuvre.

**Principe** : l'équipe prépare, l'humain décide. Rien n'est publié, poussé sur la
branche de production ni envoyé (e-mail, message de contact, réponse à un avis)
sans validation explicite.

## Mise en route d'un projet (une fois)

1. Chercher dans le `CLAUDE.md` du projet un bloc **« Équipe SEO : règles communes »**.
   S'il manque, l'ajouter (modèle ci-dessous) en demandant site, offre et zone.
2. Dossier de travail : `seo/` à la racine du projet (hors pages publiées : vérifier
   que le déploiement ne le publie pas). Livrables types :
   `seo/contexte.md`, `seo/requetes.md`, `seo/top3/<requete>.md`,
   `seo/briefs/<page>.md`, `seo/maillage.md`, `seo/liens.md`, `seo/fiche-google.md`,
   `seo/geo.md`, `seo/journal.md` (journal des actions datées), `seo/rapports/AAAA-MM.md`.
3. Données à demander (l'IA ne les voit pas seule) : export Search Console des
   3 derniers mois (requêtes + pages, CSV), 5 échanges clients réels (e-mails, avis,
   notes d'appel), top 10 Google copié pour les requêtes visées, export de backlinks
   d'un outil si disponible, relevés des réponses IA.

```markdown
## Équipe SEO : règles communes
Mon site : (URL)
Ce que je vends, à qui : (une phrase)
Ma zone : (ville, région ou pays)

Règles de toute l'équipe :
- Une requête, une page. Avant de proposer une page, vérifier qu'elle n'existe pas déjà.
- Le top 3 Google décide du type de page (article, page service, page produit, comparatif).
- Une requête sans client derrière n'est pas une priorité, même avec du volume.
- Chaque page cible reçoit au moins 3 à 5 liens internes, dans le texte, avec l'ancre exacte.
- Une page modifiée se juge à 90 jours, jamais avant.
- Aucun chiffre, aucune position, aucun volume qui ne vienne des données que je fournis.
- Rien n'est publié sans ma validation.
```

## Règles non négociables (rappel)

- **Zéro donnée inventée** : pas de volume, position, nombre de backlinks ou persona
  qui ne vienne des fichiers fournis. Si une donnée manque : la demander, ou marquer
  `[À FOURNIR]`.
- **Lire avant d'écrire** : chaque département lit `seo/contexte.md` et le livrable
  du département précédent.
- **Une requête = une page** : chercher dans le code (grep sur `<title>`, `<h1>`)
  avant toute création.
- **Journal** : toute modification de page en ligne → une ligne datée dans
  `seo/journal.md` (date, page, requête, changement). C'est ce qui permet le verdict à 90 j.

## Routage — quel département ?

| Demande | Département | Fichier |
|---|---|---|
| Qui achète, avec quels mots, zone servie | 1. Marché & clients | `departements/01-marche-clients.md` |
| Quelles requêtes viser, priorités | 2. Requêtes & intentions | `departements/02-requetes-intentions.md` |
| Type de page, concurrents réels, requête accessible ? | 3. Concurrents & top 3 | `departements/03-concurrents-top3.md` |
| Écrire / enrichir une page | 4. Pages & contenus | `departements/04-pages-contenus.md` |
| `<title>`, meta description, CTR faible | 5. Titres & clics | `departements/05-titres-clics.md` |
| Liens internes, pages orphelines, menu | 6. Maillage interne | `departements/06-maillage-interne.md` |
| Backlinks, netlinking, mentions | 7. Autorité & backlinks | `departements/07-autorite-backlinks.md` |
| Fiche Google Business Profile, avis, pages locales | 8. Fiche Google & avis | `departements/08-fiche-google-avis.md` |
| ChatGPT/Perplexity/Aperçus IA, être cité | 9. GEO & citations IA | `departements/09-geo-citations-ia.md` |
| Point du mois, quick wins, reporting | 10. Suivi & reporting | `departements/10-suivi-reporting.md` |

Ne charger que le fichier du département concerné. Chaque fichier contient :
l'**agent** (mission + règles), ses **4 skills** (procédures), ses **4 prompts**
(livrables prêts à produire) et son **workflow** (ordre des étapes).

Skills voisins à combiner si présents : `schema` (JSON-LD), `ai-seo` (GEO, llms.txt),
`seo-audit` (technique), `site-architecture` (arborescence).

## Ordre d'utilisation

- **Semaine 1** : départements 1, 2, 3 → on sait quelles requêtes viser et lesquelles sont à portée.
- **Semaines 2 à 4** : départements 4, 5, 6, une page à la fois, chacune reliée aux pages proches.
- **Ensuite** : départements 7, 8, 9, sur les pages qui ont déjà des impressions.
- **Chaque mois** : département 10. La prochaine action est une nouvelle requête, pas une nouvelle retouche.

## Format de sortie

Livrable court, en français, dans `seo/…`, avec en tête : date, sources de données
utilisées, et une section **« À valider »** listant les décisions qui reviennent à
l'humain. Terminer la réponse par la prochaine action recommandée (une seule).
